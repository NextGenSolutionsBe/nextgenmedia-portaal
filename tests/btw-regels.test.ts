// De btw volgt de klant: EU-onderneming verlegd, buiten de EU niet onderworpen, de rest Belgische btw.
// En wat de klant al heeft, ligt vast. Uitvoeren: npx tsx --test tests/btw-regels.test.ts
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { btwStand, bouwFactuur, landCodeVan } from '../lib/facturen/factuur-document'
import { heeftEuVorm, normalizeBtw, validateBtw } from '../lib/btw'
import { validateKlantBtw } from '../lib/facturen/btw-klant'
import { btwVakVan, sluitBtwAan } from '../lib/facturen/export'
import { genereer, leesInstellingen } from '../lib/fiscaal/model'
import { postenVoorContract } from '../lib/facturatie/contract-plan'
import type { ItemDetail } from '../lib/facturatie/item-model'
/* eslint-disable @typescript-eslint/no-require-imports */
const { controleerBtwNummer } = require('../lib/facturen/btw-controle-server') as typeof import('../lib/facturen/btw-controle-server')

const stand = (btw: string | null, land: string | null = null) => { const s = btwStand({ naam: 'Voorbeeld', btw, land }); return [s.regime, s.nul, !!s.fout] }

test('elke onderneming in een ander EU-land: verlegd; buiten de EU: geen Belgische btw', () => {
  for (const [btw, land] of [['DE123456789', 'Duitsland'], ['FR12345678901', 'France'], ['LU12345678', null], ['ATU12345678', 'Österreich'], ['EL123456789', 'Griekenland'], ['GR123456789', null], ['ESB12345678', 'Spanje'],
    ['IE1234567WA', 'Ierland'], ['PL1234567890', 'Polen'], ['RO12345678', 'Roemenië'], ['HU12345678', 'Hongarije'], ['HR12345678901', 'Kroatië'], ['CY12345678X', 'Cyprus'], ['NL857398957B01', 'NL'], ['FR12345678901', 'Monaco'], ['SE123456789012', 'Zweden'], ['LT123456789', 'Lithuania']] as const) {
    assert.deepEqual(stand(btw, land), ['eu_verlegd', true, false], `${btw} ${land}`)
  }
  // Noord-Ierland (XI) telt enkel voor goederen: voor diensten is het het Verenigd Koninkrijk.
  for (const [btw, land] of [['GB123456789', null], ['XI123456789', null], ['CHE-123.456.789 MWST', 'Zwitserland'], ['NO123456785MVA', null], ['12-3456789', 'Verenigde Staten'], ['DE123456789', 'Zwitserland'], ['100123456700003', 'Verenigde Arabische Emiraten']] as const) {
    assert.deepEqual(stand(btw, land), ['buiten_eu', true, false], `${btw} ${land}`)
  }
})

test('particulier, Belg of onbekend: nooit vanzelf 0%', () => {
  assert.deepEqual(stand('BE0403170701', 'België'), ['binnenland', false, false])
  assert.deepEqual(stand(null, 'Nederland'), ['eu_particulier', false, false])
  assert.deepEqual(stand(null, 'Zwitserland'), ['buiten_eu', false, false])
  for (const tekst of ['nvt', 'geen', 'particulier', 'n.v.t.', null, '', 'BR0403170701', 'BV 0403.170.701 X', 'geen 0475123456', 'US123456789']) assert.deepEqual(stand(tekst), ['onbekend', false, false], String(tekst))
})

test('spreken land en btw-nummer elkaar tegen, klopt de vorm niet of kennen we het land niet: eerst rechtzetten', () => {
  for (const [btw, land] of [['NL857398957B01', 'België'], ['BE0403170701', 'Nederland'], ['NL857398957B01', 'Duitsland'], ['GB123456789', 'Nederland'], ['DE1234567', 'Duitsland'], ['NL857398957', 'Nederland'], ['BE0403', 'Duitslnad'], [null, 'Duitslnad']] as const) {
    const s = btwStand({ naam: 'Voorbeeld', btw, land })
    assert.deepEqual([s.nul, !!s.fout], [false, true], `${btw} ${land}`)
  }
  // Een rare schrijfwijze van het land met een volledig btw-nummer: dan zegt het nummer het.
  assert.deepEqual([stand('BE0403170701', 'Belgie (BE)'), stand('NL857398957B01', 'Nederland (NL)'), stand('GB123456789', 'Groot-Brittannië')], [['binnenland', false, false], ['eu_verlegd', true, false], ['buiten_eu', true, false]])
})

test('nummers lezen: vorm per land, Noors nummer blijft Noors, landnamen en codes', () => {
  assert.equal(normalizeBtw('NO 123 456 785 MVA'), 'NO123456785MVA')
  assert.equal(normalizeBtw('No. 0403.170.701'), 'BE0403170701')
  assert.deepEqual(['ES123456789', 'ESX1234567L', 'IE1234567FA', 'XI123456789', 'NL123'].map(heeftEuVorm), [false, true, true, false, false])
  assert.equal(validateBtw('DE12').ok, false)
  assert.equal(validateBtw('CHE123456789').ok, true)
  assert.deepEqual([validateKlantBtw('12-3456789', 'Verenigde Staten'), validateKlantBtw('BE0403170700', 'België').ok, validateKlantBtw('x', 'Turkije').ok], [{ ok: true, value: '12-3456789' }, false, false])
  assert.deepEqual(['UK', 'mc', 'Estland', 'Malta', 'Deutschland', 'Pays-Bas', 'Engeland', 'DD', 'EU'].map((land) => landCodeVan({ land })), ['GB', 'FR', 'EE', 'MT', 'DE', 'NL', 'GB', null, null])
})

const detail = (k: Partial<NonNullable<ItemDetail['klant']>>, btw: number, extra: Partial<ItemDetail> = {}): ItemDetail => ({
  titel: 'Dienst', periode: '2027-01', prestatie_van: null, prestatie_tot: null, betaaltermijn: 30, mededeling: null, klant_referentie: null, bestelbon: null,
  klant: { id: 'k', naam: 'Voorbeeld', contact: null, email: null, facturatie_email: null, telefoon: null, btw: null, straat: 'Straat 1', postcode: '1000', gemeente: 'Stad', land: null, ...k },
  regels: [{ volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer', aantal: 1, eenheid: 'stuk', prijs_excl: 1000, btw_pct: btw, korting_pct: 0, is_extra: false, classificatie: 'dienst' }], ...extra,
} as unknown as ItemDetail)
const maak = (d: ItemDetail, datum = '2027-01-31', uitgereikt = false) => bouwFactuur(d, { merk: 'nextgenmedia', nummer: '2027-0099', datum, uitgereikt })

test('de factuur: juiste vermelding, tegenspraak blokkeert, en wat al uitgereikt is blijft te bekijken', () => {
  const de = maak(detail({ btw: 'DE123456789', land: 'Duitsland' }, 0))
  assert.deepEqual(de.fouten, [])
  assert.match(de.doc!.vermeldingen[0], /^Btw verlegd \(reverse charge\).*art\. 21, § 2/)
  const ch = maak(detail({ btw: 'CHE123456789', land: 'Zwitserland' }, 0))
  assert.match(ch.doc!.vermeldingen[0], /^Niet onderworpen/)
  for (const pct of [0, 21]) assert.match(maak(detail({ btw: 'NL857398957B01', land: 'België' }, pct)).fouten.join(' '), /btw-nummer van Voorbeeld is van Nederland, maar het adres is in België/)
  assert.deepEqual(maak(detail({ btw: 'NL857398957B01', land: 'België' }, 21), '2027-01-31', true).fouten, [])
  assert.match(maak(detail({ land: 'Nederland' }, 21)).waarschuwingen.join(' '), /enkel juist voor een particulier/)
  assert.match(maak(detail({ land: 'Nederland' }, 0)).fouten.join(' '), /btw-nummer uit de EU/)
})

test('datum van de prestatie en de 15de van de maand erna', () => {
  const d = detail({ btw: 'BE0403170701', land: 'België' }, 21)
  assert.deepEqual(maak(d, '2027-02-15').waarschuwingen, [])
  assert.match(maak(d, '2027-02-16').waarschuwingen.join(' '), /te laat.*15\/02\/2027/)
  assert.match(maak(detail({ btw: 'BE0403170701' }, 21, { periode: null })).waarschuwingen.join(' '), /geen periode/)
  assert.match(maak(detail({ btw: 'BE0403170701' }, 21, { periode: '2026-12' }), '2027-01-16').waarschuwingen.join(' '), /15\/01\/2027/)
})

test('contract: de klant bepaalt de btw, niet het contract', () => {
  const ai = { posten: [], btwPct: 21, moment: null, opmerkingen: [] } as never, c = { duration_type: 'eenmalig', contract_waarde_excl: 500 }
  assert.equal(postenVoorContract(c, ai, 'DE123456789').btwPct, 0)
  assert.equal(postenVoorContract(c, { ...(ai as object), btwPct: 0 } as never, 'BE0403170701').btwPct, 21)
  assert.equal(postenVoorContract(c, null, 'NL123', 'België').btwPct, 21)
})

// ── Het Europese register ────────────────────────────────────────────────────
const antwoord = (j: Rij) => (async () => new Response(JSON.stringify(j), { status: 200 })) as unknown as typeof fetch
const K = { naam: 'Voorbeeld', btw: 'DE123456789', clientId: null }

test('register: geldig geeft bewijs en wordt bewaard, ongeldig blokkeert, storing blokkeert tenzij recent geldig', async () => {
  const db = nepDatabank({ btw_controles: [] })
  const goed = await controleerBtwNummer(db as never, K, antwoord({ isValid: true, userError: 'VALID', name: 'X', address: 'Y', requestIdentifier: 'WAPI9' }))
  assert.deepEqual([goed.fout, /WAPI9/.test(goed.bewijs ?? ''), db.tabellen.btw_controles.length, db.tabellen.btw_controles[0].raadpleging], [null, true, 1, 'WAPI9'])
  // Binnen een dag niet opnieuw vragen.
  const weer = await controleerBtwNummer(db as never, K, (async () => { throw new Error('niet vragen') }) as never)
  assert.equal(weer.fout, null)
  const nee = nepDatabank({ btw_controles: [] })
  assert.match((await controleerBtwNummer(nee as never, K, antwoord({ isValid: false, userError: 'INVALID' }))).fout ?? '', /niet geldig/)
  assert.equal(nee.tabellen.btw_controles[0].geldig, false)
  const druk = antwoord({ userError: 'MS_UNAVAILABLE' })
  assert.match((await controleerBtwNummer(nepDatabank({ btw_controles: [] }) as never, K, druk)).fout ?? '', /antwoordt even niet/)
  const week = nepDatabank({ btw_controles: [{ nummer: 'DE123456789', geldig: true, gecontroleerd_op: new Date(Date.now() - 7 * 86400_000).toISOString(), raadpleging: null }] })
  const r = await controleerBtwNummer(week as never, K, druk)
  assert.deepEqual([r.fout, !!r.waarschuwing], [null, true])
  // Kan het bewijs niet bewaard worden, dan vertrekt er niets.
  const vol = nepDatabank({ btw_controles: [] }); vol.fout = (t, s) => (t === 'btw_controles' && s === 'insert' ? 'vol' : undefined)
  assert.match((await controleerBtwNummer(vol as never, K, antwoord({ isValid: true, userError: 'VALID' }))).fout ?? '', /bewijs/)
  // Kent het register ons nummer niet, dan dezelfde vraag zonder.
  const urls: string[] = []
  await controleerBtwNummer(nepDatabank({ btw_controles: [] }) as never, K, (async (u: string) => { urls.push(u); return new Response(JSON.stringify(u.includes('requester') ? { userError: 'INVALID_REQUESTER_INFO' } : { isValid: true, userError: 'VALID' })) }) as never)
  assert.deepEqual(urls.map((u) => u.includes('requester')), [true, false])
})

// ── Routes ──────────────────────────────────────────────────────────────────
const DE = '11111111-1111-4111-8111-111111111111', BE = '22222222-2222-4222-8222-222222222222', F = '33333333-3333-4333-8333-333333333333', R = '44444444-4444-4444-8444-444444444444'
const klant = (id: string, btw: string, land: string) => ({ id, company_name: 'Voorbeeld', btw_nummer: btw, adres_land: land, adres_straat: 'Straat 1', adres_postcode: '1000', adres_gemeente: 'Stad' })
const wereld = (t: Record<string, Rij[]>) => {
  const db = metKolommen(nepDatabank({
    clients: [klant(DE, 'DE123456789', 'Duitsland'), klant(BE, 'BE0403170701', 'België')], invoices: [], invoice_lines: [], recurring_invoices: [], recurring_invoice_months: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], factuur_clearfacts: [], revenue_entries: [],
    btw_controles: [{ nummer: 'DE123456789', geldig: true, gecontroleerd_op: new Date().toISOString(), raadpleging: 'W' }], ...t,
  })), from = db.from.bind(db)
  db.from = (x: string) => { const q = from(x); q.ilike = () => q.in('id', []); q.like = () => q; return q }
  return db
}
const fac = (client_id: string, pct: number, extra: Rij = {}) => ({ id: F, client_id, invoice_date: '2027-01-31', invoice_month: '2027-01', description: 'Beheer', amount_excl: 1000, vat_pct: pct, amount_incl: 1000 + 10 * pct, status: 'te_versturen', bedrijf: 'nextgenmedia', ...extra })
const lijn = (pct: number) => ({ id: 'l1', invoice_id: F, volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer', aantal: 1, eenheid: 'stuk', prijs_excl: 1000, btw_pct: pct, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst' })

test('markeren als gefactureerd gaat enkel met de juiste btw, voor een factuur en voor een maand van een reeks', async () => {
  for (const [id, pct, ok] of [[DE, 0, true], [DE, 21, false], [BE, 21, true], [BE, 0, false]] as const) {
    const db = wereld({ invoices: [fac(id, pct)], invoice_lines: [lijn(pct)] })
    const r = await roep(db, '/planner', 'POST', { body: { actie: 'verstuurd', id: `inv:${F}`, extern_factuurnummer: '2027-0099' } })
    assert.deepEqual([r.status, db.tabellen.invoices[0].status], ok ? [200, 'verstuurd'] : [409, 'te_versturen'], `${id} ${pct} ${JSON.stringify(r.body)}`)
    const e = wereld({ invoices: [fac(id, pct)], invoice_lines: [lijn(pct)] })
    assert.equal((await roep(e, '/[id]', 'POST', { id: F, body: { action: 'status', status: 'verstuurd' } })).status, ok ? 200 : 409)
    const m = wereld({ recurring_invoices: [{ id: R, client_id: id, description: 'Beheer', amount_excl: 1000, vat_pct: pct, amount_incl: 1000 + 10 * pct, start_month: '2027-01', active: true, invoice_day: 'last' }] })
    const q = await roep(m, '/planner', 'POST', { body: { actie: 'verstuurd', id: `rec:${R}:2027-01`, extern_factuurnummer: '2027-0099' } })
    assert.equal(q.status, ok ? 200 : 409, `maand ${id} ${pct} ${JSON.stringify(q.body)}`)
  }
})

test('een andere klant op een open factuur: de btw volgt in beide richtingen, ook zonder de artikelen mee te sturen', async () => {
  for (const [van, naar, pct, wordt] of [[BE, DE, 21, 0], [DE, BE, 0, 21]] as const) {
    const db = wereld({ invoices: [fac(van, pct)], invoice_lines: [lijn(pct)] })
    const r = await roep(db, '/[id]', 'PATCH', { id: F, body: { client_id: naar } })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual([db.tabellen.invoices[0].vat_pct, db.tabellen.invoice_lines[0].btw_pct, db.tabellen.invoices[0].amount_incl], [wordt, wordt, 1000 + 10 * wordt])
  }
})

test('wat de klant al heeft (mail of Peppol): bedrag, btw, nummer en datum liggen vast, niet terug en niet weg', async () => {
  const weg = () => wereld({ invoices: [fac(BE, 21, { status: 'verstuurd', extern_factuurnummer: '2027-0099', sent_at: '2027-01-31T10:00:00Z' })], invoice_lines: [lijn(21)], factuur_peppol: [{ id: 'p', item_id: `inv:${F}`, invoice_id: F, nummer: '2027-0099', status: 'verstuurd', created_at: '2027-01-31T10:00:00Z' }] })
  for (const body of [{ al_vertrokken: true, regels: [{ ...lijn(21), prijs_excl: 900 }] }, { al_vertrokken: true, client_id: DE }, { sent_at: '2027-02-02' }, { extern_factuurnummer: '2027-0100' }]) {
    const db = weg(), r = await roep(db, '/[id]', 'PATCH', { id: F, body })
    assert.deepEqual([r.status, db.tabellen.invoices[0].amount_excl, db.tabellen.invoices[0].extern_factuurnummer, db.tabellen.invoices[0].client_id], [409, 1000, '2027-0099', BE], JSON.stringify(body))
  }
  const notitie = weg()
  assert.equal((await roep(notitie, '/[id]', 'PATCH', { id: F, body: { note: 'Gebeld' } })).status, 200)
  // Per vergissing geannuleerd: ze komt terug als gefactureerd, met haar nummer en haar dag.
  const fout = weg(); Object.assign(fout.tabellen.invoices[0], { status: 'geannuleerd', sent_at: null })
  assert.equal((await roep(fout, '/[id]', 'POST', { id: F, body: { action: 'status', status: 'te_versturen' } })).status, 409)
  assert.equal((await roep(fout, '/planner', 'POST', { body: { actie: 'heropen', id: `inv:${F}` } })).status, 200)
  assert.deepEqual([fout.tabellen.invoices[0].status, fout.tabellen.invoices[0].extern_factuurnummer, fout.tabellen.invoices[0].sent_at], ['verstuurd', '2027-0099', '2027-01-31T10:00:00Z'])
  // Een mail die afbrak voor ze vertrok, legt niets vast.
  const af = weg(); af.tabellen.factuur_peppol = []; af.tabellen.factuur_links = [{ id: 'm', item_id: `inv:${F}`, invoice_id: F, nummer: '2027-0099', status: 'bezig', created_at: '2027-01-01T00:00:00Z' }]; af.tabellen.factuur_links[0].created_at = '2020-01-01T00:00:00Z'
  assert.equal((await roep(af, '/[id]', 'PATCH', { id: F, body: { al_vertrokken: true, regels: [{ ...lijn(21), prijs_excl: 900 }] } })).status, 200)
  for (const [pad, body] of [['/planner', { actie: 'heropen', id: `inv:${F}` }], ['/[id]', { action: 'status', status: 'te_versturen' }]] as const) {
    const db = weg(), r = await roep(db, pad, 'POST', { id: F, body })
    assert.deepEqual([r.status, db.tabellen.invoices[0].status], [409, 'verstuurd'], pad)
  }
})

test('export: btw-regel en vak, en de btw telt op tot wat op de factuur staat', () => {
  assert.deepEqual(btwVakVan({ btw: 'DE123456789' }, 0), { land: 'Duitsland', btw_regel: 'Btw verlegd (EU)', vak: '44' })
  assert.equal(btwVakVan({ btw: 'CHE123456789', land: 'Zwitserland' }, 0).vak, '47')
  assert.equal(btwVakVan({ btw: 'BE0403170701' }, 21).vak, '03')
  assert.equal(btwVakVan({ btw: 'BE0403170701' }, 0).vak, 'nakijken')
  const l = [1, 2, 3].map(() => ({ btw_pct: 21, excl: 0.07, btw: 0.01, incl: 0.08 }))
  sluitBtwAan(l)
  assert.equal(Math.round(l.reduce((t, r) => t + r.btw, 0) * 100), 4)
})

test('intracommunautaire opgave komt vanzelf in het kwartaal met verlegde facturen, met de bedragen', () => {
  const t = genereer(leesInstellingen({}), { vandaag: '2027-01-02', verlegd: { '2027-Q1': [{ btw: 'DE123456789', naam: 'Voorbeeld', bedrag: 1247.5 }] } })
  const ic = t.filter((s) => s.sleutel.startsWith('ic:'))
  assert.deepEqual(ic.map((s) => [s.sleutel, s.wettelijke_deadline]), [['ic:bv:2027-Q1', '2027-04-25']])
  assert.match(ic[0].uitleg ?? '', /DE123456789 · Voorbeeld · € 1\.247,50/)
  assert.equal(genereer(leesInstellingen({}), { vandaag: '2027-01-02' }).some((s) => s.sleutel.startsWith('ic:')), false)
})

test('een reeks van een buitenlandse naar een Belgische klant: ook een open maand met een eigen bedrag krijgt weer btw', async () => {
  const db = wereld({
    recurring_invoices: [{ id: R, client_id: DE, description: 'Beheer', amount_excl: 1000, vat_pct: 0, amount_incl: 1000, start_month: '2027-01', active: true, invoice_day: 'last' }],
    recurring_invoice_months: [{ id: 'm1', recurring_id: R, month: '2027-02', status: 'te_versturen', amount_excl: 1500, vat_pct: 0, amount_incl: 1500, invoice_id: null }],
  })
  const r = await roep(db, '/recurring/[id]', 'PATCH', { id: R, body: { client_id: BE } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual([db.tabellen.recurring_invoices[0].vat_pct, ...db.tabellen.recurring_invoice_months.map((m) => [m.vat_pct, m.amount_incl])], [21, [21, 1815]])
})
