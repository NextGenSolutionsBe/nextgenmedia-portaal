// Creditnota's: nooit meer dan de factuur, de factuur zelf verandert nooit, en elk cijfer trekt ze af.
// Uitvoeren: npx tsx --test tests/creditnota.test.ts
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alsCredit, alsPositief, creditRegels, somCent, teCrediteren, waaromGeenCredit } from '../lib/facturen/creditnota'
import { berekenTotalen, type FactuurRegel } from '../lib/facturen/regels'
import { bouwFactuur, docWoord, factuurBestandsnaam } from '../lib/facturen/factuur-document'
import { recommandCreditnota } from '../lib/facturen/peppol'
import { betaalBlokHtml, factuurBlokHtml, factuurMailVoorstel, mailInfo } from '../lib/facturen/factuur-mail'
import { maakFactuurPdf } from '../lib/facturen/factuur-pdf'
import { btwVakVan, sluitBtwAan } from '../lib/facturen/export'
import { bouwFeiten } from '../lib/omzet/analyse'
import type { ItemDetail } from '../lib/facturatie/item-model'

const regel = (d: Partial<FactuurRegel> = {}): FactuurRegel => ({ volgnr: 1, artikel: 'Video', omschrijving: 'Video', aantal: 1, eenheid: 'stuk', prijs_excl: 100, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', ...d } as FactuurRegel)

test('een volledige creditnota is tot op de cent het omgekeerde van de factuur', () => {
  let z = 7
  const r = () => (z = (z * 16807) % 2147483647) / 2147483647
  for (let k = 0; k < 400; k++) {
    const f = Array.from({ length: 1 + Math.floor(r() * 4) }, () => regel({
      aantal: Math.round(r() * 1000) / 100 + 0.25, prijs_excl: Math.round(r() * 30000) / 100 + 1, btw_pct: [0, 6, 12, 21][Math.floor(r() * 4)],
      korting_pct: r() < 0.3 ? Math.round(r() * 50) : 0, korting_eur: r() < 0.2 ? Math.round(r() * 20) : 0, is_extra: r() < 0.3,
    }))
    const t = berekenTotalen(f), vol = f.map((x) => berekenTotalen([x]).excl)
    const c = creditRegels(f, vol)
    if (!t.excl) continue
    assert.equal(c.fout, null)
    const n = berekenTotalen(c.regels)
    assert.deepEqual([n.excl, n.incl, n.contractueel.excl], [-t.excl, -t.incl, t.contractueel.excl ? -t.contractueel.excl : 0])
    assert.equal(berekenTotalen(alsPositief(c.regels)).incl, t.incl)
    assert.equal(somCent(teCrediteren(f, [c.regels])), 0)
  }
})

test('nooit meer dan er op de factuur staat, ook niet met een vorige creditnota', () => {
  const f = [regel(), regel({ prijs_excl: 50, btw_pct: 6 })]
  assert.match(creditRegels(f, [120, 0]).fout!, /maar €\s?100,00/)
  assert.match(creditRegels(f, [0, 0]).fout!, /minstens één regel/)
  assert.match(creditRegels(f, [-5, 0]).fout!, /geldig bedrag/)
  assert.match(creditRegels(f, [Number.NaN, 0]).fout!, /geldig bedrag/)
  const eerste = creditRegels(f, [60, 0])
  assert.deepEqual([eerste.regels.length, eerste.regels[0].aantal, eerste.regels[0].prijs_excl], [1, 1, -60])
  assert.match(creditRegels(f, [41, 0], [eerste.regels]).fout!, /vorige creditnota/)
  assert.equal(creditRegels(f, [40, 50], [eerste.regels]).fout, null)
})

test('wanneer het niet kan, staat er waarom', () => {
  const ok = { gefactureerd: true, nummer: '2027-0020', datum: '2026-12-31', isCredit: false, restCent: 100 }
  assert.equal(waaromGeenCredit(ok), null)
  assert.match(waaromGeenCredit({ ...ok, isCredit: true })!, /zelf een creditnota/)
  assert.match(waaromGeenCredit({ ...ok, gefactureerd: false })!, /nog niet verstuurd/)
  assert.match(waaromGeenCredit({ ...ok, nummer: ' ' })!, /factuurnummer/)
  assert.match(waaromGeenCredit({ ...ok, restCent: 0 })!, /volledig gecrediteerd/)
  assert.match(waaromGeenCredit({ ...ok, nummer: '2026-110', datum: '2026-10-15' })!, /niet met de app gemaakt/)
  assert.equal(alsCredit('Factuur 1: de factuur heeft een factuurnummer, facturatie blijft'), 'Creditnota 1: de creditnota heeft een creditnotanummer, facturatie blijft')
})

// ── Het document ────────────────────────────────────────────────────────────
const detail = (d: Partial<ItemDetail> = {}, k: object = {}): ItemDetail => ({
  titel: 'Creditnota op factuur 2027-0020', periode: '2027-01', prestatie_van: null, prestatie_tot: null, betaaltermijn: 0, mededeling: null, klant_referentie: null, bestelbon: 'PO-12',
  klant: { id: 'k', naam: 'Voorbeeld BV', contact: null, email: null, facturatie_email: 'a@voorbeeld.test', telefoon: null, btw: 'BE0403170701', straat: 'Straat 1', postcode: '1000', gemeente: 'Brussel', land: 'België', ...k },
  regels: [regel({ prijs_excl: -1000, omschrijving: 'Beheer januari' })], credit: { nummer: '2027-0020', datum: '2026-12-31', reden: 'Verkeerd bedrag' }, ...d,
} as unknown as ItemDetail)
const maak = (d: ItemDetail, merk: 'nextgenmedia' | 'nextgensolutions' = 'nextgenmedia') => bouwFactuur(d, { merk, nummer: '2027-0031', datum: '2027-01-02' })

test('document: positieve bedragen, verwijzing, wettelijke zin en niets te betalen', async () => {
  const u = maak(detail())
  assert.deepEqual(u.fouten, [])
  const d = u.doc!
  assert.deepEqual([docWoord(d), d.totalen.excl, d.totalen.incl, d.credit!.nummer], ['Creditnota', 1000, 1210, '2027-0020'])
  assert.match(d.vermeldingen.join(' '), /Btw terug te storten aan de Staat in de mate waarin ze oorspronkelijk in aftrek werd gebracht/)
  assert.match(factuurBestandsnaam(d), /^Creditnota/)
  for (const merk of ['nextgenmedia', 'nextgensolutions'] as const) assert.ok((await maakFactuurPdf(maak(detail(), merk).doc!)).length > 5000)
  // Verlegde btw: dezelfde vermelding als de factuur, niet de zin over teruggestorte btw.
  const nl = maak(detail({ regels: [regel({ prijs_excl: -1000, btw_pct: 0 })] }, { btw: 'NL857398957B01', land: 'Nederland' }))
  assert.deepEqual(nl.fouten, [])
  assert.doesNotMatch(nl.doc!.vermeldingen.join(' '), /terug te storten/)
  assert.match(nl.doc!.vermeldingen.join(' '), /verlegd/i)
})

test('een verkeerd tarief rechtzetten: de creditnota draagt het tarief van de factuur', () => {
  // De factuur ging met 21% naar Nederland. De creditnota moet exact dat rechtzetten, dus ook met 21%.
  const u = maak(detail({}, { btw: 'NL857398957B01', land: 'Nederland' }))
  assert.deepEqual(u.fouten, [])
  assert.equal(u.doc!.totalen.incl, 1210)
})

test('Peppol: een creditnota met positieve regels en de verwijzing naar de factuur', () => {
  const b = recommandCreditnota(maak(detail()).doc!, { base64: 'x', bestandsnaam: 'c.pdf' }) as unknown as { documentType: string; document: Rij }
  assert.equal(b.documentType, 'creditNote')
  assert.equal(b.document.creditNoteNumber, '2027-0031')
  assert.equal(b.document.invoiceNumber, undefined)
  assert.deepEqual(b.document.invoiceReferences, [{ id: '2027-0020', issueDate: '2026-12-31' }])
  assert.equal(b.document.dueDate, undefined)
  assert.ok(!JSON.stringify(b.document.lines).includes('-1000'))
})

test('mail: nergens een vraag om te betalen', () => {
  const i = mailInfo(maak(detail()).doc!, false), v = factuurMailVoorstel(i, { contact: 'Jan Voorbeeld', afzender: 'Bram' })
  assert.match(v.onderwerp, /Creditnota 2027-0031/)
  assert.match(`${v.tekst} ${v.knop}`, /creditnota/i)
  const alles = `${v.onderwerp} ${v.tekst} ${factuurBlokHtml(i)} ${betaalBlokHtml(i, { qrUrl: 'https://x.test/qr', voorwaarden: 'https://x.test/v' })}`
  assert.doesNotMatch(alles, /IBAN|vervaldatum|te betalen|x\.test\/qr/i)
})

test('boekhouding: vak 49 en 64, of 48 bij verlegde btw, en de btw sluit aan', () => {
  assert.equal(btwVakVan({ naam: 'A', btw: 'BE0403170701', land: 'België' } as never, 21, true).vak, '49 en 64')
  assert.equal(btwVakVan({ naam: 'A', btw: 'NL857398957B01', land: 'Nederland' } as never, 0, true).vak, '48')
  assert.equal(btwVakVan({ naam: 'A', btw: 'CHE123456789', land: 'Zwitserland' } as never, 0, true).vak, '49')
  assert.equal(btwVakVan({ naam: 'A', btw: 'BE0403170701', land: 'België' } as never, 21).vak, '03')
  const rij = (excl: number) => ({ factuurnummer: 'c', btw_pct: 21, excl, btw: Math.round(excl * 21) / 100, incl: 0 })
  const plus = [rij(33.33), rij(33.33), rij(33.35)], min = [rij(-33.33), rij(-33.33), rij(-33.35)]
  const som = (l: { btw: number }[]) => Math.round(l.reduce((t, x) => t + x.btw, 0) * 100)
  assert.equal(som(sluitBtwAan(plus as never) as never ?? plus), -som(sluitBtwAan(min as never) as never ?? min))
})

test('omzetrapport: de creditnota gaat eraf en staat nooit open', () => {
  const f = (id: string, d: Rij = {}) => ({ id, client_id: 'k', status: 'verstuurd', invoice_date: '2026-12-31', amount_excl: 100, amount_incl: 121, description: 'Video', ...d })
  const feiten = bouwFeiten([f('a'), f('b', { amount_excl: -40, amount_incl: -48.4 })] as never, [], [], [])
  assert.equal(feiten.reduce((t, x) => t + x.bedrag, 0), 6000)
  const c = feiten.find((x) => x.invoice_id === 'b')!
  assert.deepEqual([c.soort, c.open, c.ontvangen, c.status], ['credit', 0, 0, 'gecrediteerd'])
})

// ── De route ────────────────────────────────────────────────────────────────
const F = '11111111-1111-4111-8111-111111111111', K = '33333333-3333-4333-8333-333333333333', NR = '2027-0020'
function wereld(o: Record<string, Rij[]> = {}): Db {
  const db = metKolommen(nepDatabank({
    invoices: [{ id: F, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', status: 'verstuurd', description: 'Video', amount_excl: 150, amount_incl: 181.5, vat_pct: 21, invoice_date: '2026-12-31', invoice_month: '2026-12', gebundeld_in: null, extern_factuurnummer: NR, payment_term_days: 30, sent_at: '2026-12-30T10:00:00.000000+00:00', cancelled_at: null, voorstel_sleutel: null, kind: 'client', service_slug: 'video', credit_van: null, periode: '2026-12' }],
    invoice_lines: [{ id: 'a', invoice_id: F, volgnr: 1, prijs_excl: 100 }, { id: 'b', invoice_id: F, volgnr: 2, prijs_excl: 50 }].map((r) => ({ ...regel(), recurring_id: null, opmerking: null, contract_id: null, service_slug: 'video', dienst: null, bedrijf: null, ...r })),
    invoice_costs: [], invoice_cost_log: [], invoice_bijlagen: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], revenue_entries: [], contracts: [], recurring_invoices: [], recurring_invoice_months: [], ngs_workflows: [],
    clients: [{ id: K, company_name: 'Klant A', btw_nummer: 'BE0403170701' }], ...o,
  }))
  const from = db.from.bind(db)
  db.from = (tabel: string) => { const q = from(tabel); q.ilike = q.like; return q }
  return db
}
const post = (db: Db, body: Rij) => roep(db, '/creditnota', 'POST', { body: { id: `inv:${F}`, reden: 'Verkeerd bedrag', ...body } })

test('maken: één nieuwe rij bij Te factureren, de factuur blijft exact zoals ze was', async () => {
  const db = wereld(), toen = structuredClone(db.tabellen.invoices[0])
  assert.equal((await post(db, { bedragen: [100, 50], reden: ' ' })).status, 400)
  assert.equal((await post(db, { bedragen: [100] })).status, 409)
  assert.equal(db.tabellen.invoices.length, 1)
  const r = await post(db, { bedragen: [100, 20] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const c = db.tabellen.invoices[1]
  assert.deepEqual([c.status, c.amount_excl, c.amount_incl, c.credit_van, c.credit_van_nummer, c.credit_reden, c.periode, c.bedrijf, c.extern_factuurnummer ?? null], ['te_versturen', -120, -145.2, `inv:${F}`, NR, 'Verkeerd bedrag', '2026-12', 'nextgenmedia', null])
  assert.deepEqual(db.tabellen.invoice_lines.filter((l) => l.invoice_id === c.id).map((l) => [l.prijs_excl, l.service_slug]), [[-100, 'video'], [-20, 'video']])
  assert.deepEqual(db.tabellen.invoices[0], toen)
  // Wat er al staat telt mee: er is nog 30 over.
  assert.equal((await post(db, { bedragen: [0, 31] })).status, 400)
  const stand = await roep(db, '/creditnota', 'GET', { qs: `?id=inv:${F}` })
  assert.deepEqual([stand.body.rest_excl, stand.body.eerder.length, stand.body.eerder[0].bedrag_excl], [30, 1, 120])
  // Van een creditnota maak je geen creditnota.
  assert.match((await roep(db, '/creditnota', 'POST', { body: { id: `inv:${c.id}`, bedragen: [10, 0], reden: 'nee' } })).body.error, /zelf een creditnota/)
})

test('na een creditnota liggen factuur en creditnota vast', async () => {
  const db = wereld()
  assert.equal((await post(db, { bedragen: [100, 50] })).status, 200)
  const c = db.tabellen.invoices[1].id as string
  assert.match((await post(db, { bedragen: [1, 0] })).body.error, /volledig gecrediteerd/)
  const toen = structuredClone(db.tabellen)
  for (const [wat, r] of [
    ['factuur weg', await roep(db, '/[id]', 'DELETE', { id: F })],
    ['factuur annuleren', await roep(db, '/planner', 'POST', { body: { actie: 'annuleer', id: `inv:${F}` } })],
    ['ander bedrag op de creditnota', await roep(db, '/[id]', 'PATCH', { id: c, body: { amount_excl: 5 } })],
    ['regel bij op de creditnota', await roep(db, '/kosten', 'POST', { body: { actie: 'lijn_toevoegen', invoice_id: c, omschrijving: 'Extra', prijs_excl: 10 } })],
  ] as const) assert.ok([400, 409].includes(r.status), `${wat}: ${r.status} ${JSON.stringify(r.body)}`)
  assert.deepEqual(db.tabellen, toen)
  // Zolang ze niet vertrok, mag de creditnota zelf weer weg. Dan kan het opnieuw.
  assert.equal((await roep(db, '/[id]', 'DELETE', { id: c })).status, 200)
  assert.equal(db.tabellen.invoices.length, 1)
  assert.equal((await post(db, { bedragen: [150 - 50, 0] })).status, 200)
})

test('twee collega\'s tegelijk crediteren samen nooit te veel', async () => {
  const db = wereld()
  let een = false
  db.voor = (tabel, soort) => {
    if (tabel !== 'invoices' || soort !== 'insert' || een) return
    een = true
    db.tabellen.invoices.push({ ...db.tabellen.invoices[0], id: 'ander', status: 'verstuurd', extern_factuurnummer: '2027-0030', credit_van: `inv:${F}`, amount_excl: -150 })
    db.tabellen.invoice_lines.push({ ...db.tabellen.invoice_lines[0], id: 'z', invoice_id: 'ander', prijs_excl: -150 })
  }
  const r = await post(db, { bedragen: [100, 0] })
  assert.equal(r.status, 409)
  assert.deepEqual(db.tabellen.invoices.map((x) => x.id), [F, 'ander'])
})

test('een storing is nooit "er is nog niets gecrediteerd"', async () => {
  const db = wereld()
  db.fout = (tabel, soort, k) => (tabel === 'invoices' && soort === 'select' && k.includes('credit_reden') ? 'even weg' : undefined)
  assert.equal((await post(db, { bedragen: [100, 0] })).status, 500)
  assert.equal(db.tabellen.invoices.length, 1)
})

test('ook op een gefactureerde maand van een reeks, en die maand ligt dan vast', async () => {
  const R = '22222222-2222-4222-8222-222222222222', JAN = `rec:${R}:2026-12`
  const db = wereld({
    invoices: [], invoice_lines: [],
    recurring_invoices: [{ id: R, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', description: 'Hosting', amount_excl: 65, amount_incl: 78.65, vat_pct: 21, invoice_day: 'last', start_month: '2026-10', end_month: '2027-12', active: true, deleted_at: null, revenue_id: null, service_slug: 'hosting' }],
    recurring_invoice_months: [{ id: 'dec', recurring_id: R, month: '2026-12', status: 'verstuurd', invoice_id: null, verwijderd_op: null, billing_date: null, amount_excl: 65, amount_incl: 78.65, vat_pct: 21, extern_factuurnummer: NR, sent_at: '2026-12-31T10:00:00.000000+00:00', cancelled_at: null }],
  })
  const reeks = structuredClone(db.tabellen.recurring_invoices), maand = structuredClone(db.tabellen.recurring_invoice_months)
  const r = await roep(db, '/creditnota', 'POST', { body: { id: JAN, bedragen: [65], reden: 'Hosting stond al stop' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const c = db.tabellen.invoices[0]
  assert.deepEqual([c.amount_excl, c.credit_van, c.credit_van_nummer, c.terugkerende_omzet], [-65, JAN, NR, true])
  assert.deepEqual([db.tabellen.recurring_invoices, db.tabellen.recurring_invoice_months], [reeks, maand])
  // Terug naar Te factureren kan niet meer: de creditnota verwijst naar haar nummer.
  const terug = await roep(db, '/planner', 'POST', { body: { actie: 'heropen', id: JAN } })
  assert.equal(terug.status, 409, JSON.stringify(terug))
  assert.match(terug.body.error, new RegExp(NR))
  const f = wereld()
  assert.equal((await post(f, { bedragen: [10, 0] })).status, 200)
  assert.equal((await roep(f, '/planner', 'POST', { body: { actie: 'heropen', id: `inv:${F}` } })).status, 409)
})
