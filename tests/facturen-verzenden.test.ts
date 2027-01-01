// Verkoopfacturen: btw per tarief, kilometertarief met vier decimalen, de verrekening
// van de audit, kosten van samengevoegde facturen, nummers die al vertrokken en de
// maanden van een reeks in de export (25 dec 2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

// 'server-only' weigert buiten Next.
const echt = (Module as unknown as { _load: (r: string, ...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (r: string, ...a: unknown[]) => unknown })._load = function (r: string, ...a: unknown[]) {
  return r === 'server-only' ? {} : echt.call(this, r, ...a)
}

import { berekenRegel, berekenTotalen, nieuweRegel, normaliseerRegels, samengevoegdeRegels } from '../lib/facturen/regels'
import { bouwFactuur, eenheidsprijsBe, factuurTotalen } from '../lib/facturen/factuur-document'
import { bundelTotalen, regelsUitRijen } from '../lib/facturen/bundel'
import { opFactuur, totaalVan, workflowRegels, auditRegels, verrekening } from '../lib/ngs/facturatie'
import { berekenKostenWinst, type Lijn } from '../lib/facturen/kosten-winst'
import { isZelfdeItem, vertrokOpAnder } from '../lib/facturen/nummer-vertrokken'
import { exportMaanden, type ExportMaand, type ExportReeks } from '../lib/facturen/export'
import { naarCsv } from '../lib/financieel/fase7'
import { prijsTekst, regelKopie, type ItemDetail } from '../lib/facturatie/item-model'

// ── Btw en kilometers ───────────────────────────────────────────────────────
test('btw wordt per tarief op het totaal gerekend, zoals op de pdf en via Peppol', () => {
  const regels = Array.from({ length: 10 }, () => nieuweRegel({ artikel: 'Druk', aantal: 1, prijs_excl: 1.05 }))
  const t = berekenTotalen(regels)
  assert.equal(t.excl, 10.5)
  assert.equal(t.btw, 2.21) // per regel afgerond was dit 2,20
  assert.equal(t.incl, 12.71)
  assert.equal(t.incl, factuurTotalen(regels).incl)
})
test('btw met twee tarieven en extra kosten: de delen tellen op tot het geheel', () => {
  const regels = [
    ...Array.from({ length: 7 }, () => nieuweRegel({ artikel: 'A', prijs_excl: 1.05 })),
    ...Array.from({ length: 3 }, () => nieuweRegel({ artikel: 'B', prijs_excl: 1.05, is_extra: true })),
    nieuweRegel({ artikel: 'C', prijs_excl: 33.33, btw_pct: 6 }),
  ]
  const t = berekenTotalen(regels), f = factuurTotalen(regels)
  assert.deepEqual([t.excl, t.btw, t.incl], [f.excl, f.btw, f.incl])
  const cent = (n: number) => Math.round(n * 100)
  assert.equal(cent(t.contractueel.btw) + cent(t.extra.btw), cent(t.btw))
  assert.equal(cent(t.contractueel.excl) + cent(t.extra.excl), cent(t.excl))
  assert.equal(t.perBtw.reduce((s, p) => s + cent(p.btw), 0), cent(t.btw))
})
test('een kilometertarief houdt vier decimalen, een gewone prijs twee', () => {
  const [km, stuk] = normaliseerRegels([
    { artikel: 'Kilometervergoeding', aantal: 160, eenheid: 'km', prijs_excl: 0.4415 },
    { artikel: 'Ontwerp', aantal: 3, eenheid: 'stuk', prijs_excl: 10.005 },
  ])
  assert.equal(km.prijs_excl, 0.4415)
  assert.equal(berekenRegel(km).excl, 70.64) // 160 × 0,44 was 70,40
  assert.equal(stuk.prijs_excl, 10.01)
  // De kopieertekst en het scherm tonen het tarief waarmee gerekend is.
  assert.match(regelKopie(km), /160 km × €0,4415 excl\. btw = €70,64/)
  assert.match(regelKopie(stuk), /3 stuks × €10,01 excl/)
  assert.deepEqual([0.4415, 0.44, 250].map((n) => prijsTekst(n).replace(/\s/g, ' ')), ['€ 0,4415', '€ 0,44', '€ 250'])
  assert.equal(eenheidsprijsBe(0.4415), '€ 0,4415')
  assert.equal(eenheidsprijsBe(1250), '€ 1.250,00')
  assert.match(naarCsv([{ factuurnummer: '2026-001', datum: '2026-12-01', klant: 'K', btw_nummer: '', handelsnaam: '', bedrijf: '', dienst: '', omschrijving: 'km', aantal: 160, eenheidsprijs: 0.4415, btw_pct: 21, excl: 70.64, btw: 14.83, incl: 85.47, referentie: '' }]), /;160;0,4415;21;70,64;14,83;85,47;/)
})

// ── De audit verrekenen ─────────────────────────────────────────────────────
const alsRijen = (r: ReturnType<typeof opFactuur>) => r.map((x, i) => ({ id: String(i), volgnr: i + 1, artikel: x.artikel, omschrijving: x.omschrijving, aantal: 1, eenheid: 'forfait', prijs_excl: x.prijs, korting_eur: x.korting, btw_pct: 21 }))
test('de verrekening van de audit telt in elk totaal van de factuur', () => {
  const v = verrekening(1040, 4200)
  const regels = workflowRegels('Offertes automatisch', 'Maakt offertes op', 4200, v.verrekend)
  const rijen = alsRijen(opFactuur(regels))
  assert.equal(rijen.length, 1)
  assert.match(rijen[0].omschrijving, /^Maakt offertes op\. Verrekening audit: /)
  const n = normaliseerRegels(rijen)
  assert.equal(berekenTotalen(n).excl, 3160)
  assert.equal(berekenTotalen(n).excl, totaalVan(regels)) // = het bedrag op de factuur zelf
  assert.equal(bundelTotalen(regelsUitRijen(rijen, 21)).excl, 3160)
  const detail = {
    klant: { id: 'k', naam: 'Klant BV', contact: null, email: null, facturatie_email: null, telefoon: null, btw: 'BE0403170701', straat: 'Straat 1', postcode: '3500', gemeente: 'Hasselt', land: 'België' },
    project: null, titel: 'Offertes automatisch', type: 'eenmalig', datum: '2026-12-01', prestatie_van: null, prestatie_tot: null, periode: null,
    betaaltermijn: 30, klant_referentie: null, regels: n, mededeling: null, notitie: null, extern_factuurnummer: null,
  } as unknown as ItemDetail
  const u = bouwFactuur(detail, { merk: 'nextgensolutions', nummer: '2027-0001', datum: '2026-12-01' })
  assert.deepEqual(u.fouten, [])
  assert.equal(u.doc!.totalen.excl, 3160)
  assert.equal(u.doc!.totalen.incl, 3823.6)
})
test('zonder verrekening blijven de regels zoals ze waren', () => {
  assert.deepEqual(opFactuur(auditRegels(2, 1040)).map((r) => [r.prijs, r.korting, r.omschrijving]), [[1040, 0, 'Audit van 2 processen, met rapport en presentatie.']])
  assert.equal(opFactuur(workflowRegels('W', null, 2500, 0)).length, 1)
})

// ── Kosten en winst ─────────────────────────────────────────────────────────
const lijn = (d: Partial<Lijn>): Lijn => ({ id: 'l1', volgnr: 1, omschrijving: 'Strategie', aantal: 1, prijs_excl: 1000, btw_pct: 21, classificatie: 'dienst', opmerking: null, ...d })
const reken = (omzet: number, l: Lijn) => berekenKostenWinst({ omzet_excl: omzet, btw_pct: 21, omschrijving: null, factuurstatus: 'te_versturen', lijnen: [l], kosten: [], geenDirecteKostenBevestigd: true })
test('een korting op een regel is geen verschil met de factuur', () => {
  for (const [omzet, l] of [[900, lijn({ korting_pct: 10 })], [750, lijn({ korting_eur: 250 })], [850, lijn({ korting_pct: 10, korting_eur: 50 })]] as const) {
    const r = reken(omzet, l)
    assert.equal(r.lijnenTotaal, omzet)
    assert.deepEqual(r.waarschuwingen, [])
    assert.equal(r.status, 'geen_directe_kosten')
  }
  // Een echt verschil blijft een waarschuwing, en een lijn van een creditnota is het omgekeerde van die op de factuur, ook met korting.
  assert.equal(reken(1000, lijn({ korting_pct: 10 })).status, 'controle_vereist')
  const credit = reken(-90, lijn({ prijs_excl: -100, korting_pct: 10 }))
  assert.deepEqual([credit.lijnenTotaal, credit.waarschuwingen], [-90, []])
  assert.equal(reken(-100, lijn({ prijs_excl: -100 })).lijnenTotaal, -100)
})

type Rij = Record<string, unknown>
/** Een kleine nagebootste databank: in, or (kind), like, order, range (hoogstens 1000 rijen) en een teller van de langste lijst ids. */
function nepDb(tabellen: Record<string, Rij[]>, o: { fout?: string; zonderKolom?: string } = {}) {
  const stand = { langsteLijst: 0 }
  const from = (t: string) => {
    let rijen = [...(tabellen[t] ?? [])]
    let fout: { message: string } | null = o.fout === t ? { message: 'even niet bereikbaar' } : null
    const kolom = (k: string) => { if (o.zonderKolom && k.includes(o.zonderKolom)) fout = { message: `column invoices.${o.zonderKolom} does not exist` } }
    const q = {
      select(v: string) { kolom(v); return q },
      in(k: string, lijst: unknown[]) { kolom(k); stand.langsteLijst = Math.max(stand.langsteLijst, lijst.length); rijen = rijen.filter((r) => lijst.includes(r[k])); return q },
      eq(k: string, v: unknown) { rijen = rijen.filter((r) => r[k] === v); return q },
      neq(k: string, v: unknown) { rijen = rijen.filter((r) => r[k] !== v); return q },
      or() { rijen = rijen.filter((r) => !r.kind || r.kind === 'client'); return q },
      ilike(k: string, p: string) { rijen = rijen.filter((r) => new RegExp(`^${p.replace(/%/g, '.*')}$`, 'i').test(String(r[k] ?? ''))); return q },
      like(k: string, p: string) { rijen = rijen.filter((r) => String(r[k] ?? '').startsWith(p.replace('%', ''))); return q },
      order(k: string) { rijen = rijen.sort((a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? ''))); return q },
      limit() { return q },
      range(a: number, b: number) { rijen = rijen.slice(a, Math.min(b + 1, a + 1000)); return q },
      then(ok: (x: { data: Rij[] | null; error: { message: string } | null }) => unknown) { return Promise.resolve({ data: fout ? null : rijen.slice(0, 1000), error: fout }).then(ok) },
    }
    return q
  }
  return { admin: { from } as never, stand }
}
const factuur = (id: string, d: Rij = {}): Rij => ({ id, amount_excl: 1000, vat_pct: 21, amount_incl: 1210, status: 'te_versturen', kind: 'client', invoice_month: '2027-01', contract_id: null, gebundeld_in: null, ...d })
const kost = (id: string, invoice_id: string, bedrag: number | null, d: Rij = {}): Rij => ({ id, invoice_id, recurring_id: null, line_id: null, omschrijving: id, kostprijs_excl: bedrag, status: 'actief', created_at: id, ...d })

const samengevoegd = () => ({
  invoices: [
    factuur('hoofd', { contract_id: 'A', amount_excl: 2000 }),
    factuur('kind', { contract_id: 'B', status: 'geannuleerd', gebundeld_in: 'hoofd' }),
    factuur('los', { contract_id: 'B' }),
  ],
  invoice_costs: [kost('k1', 'hoofd', 100), kost('k2', 'kind', 300, { line_id: 'lijn-van-kind' }), kost('k3', 'kind', 50, { status: 'geannuleerd' })],
})
test('kosten van een samengevoegde factuur tellen op de factuur waar ze in zit, één keer', async () => {
  const { kostenPerFactuur, directeKostenPerJaar } = await import('../lib/facturen/kosten-data')
  const { admin } = nepDb(samengevoegd())
  const per = await kostenPerFactuur(admin, ['hoofd', 'kind', 'los'], [])
  assert.equal(per.get('one:hoofd')!.berekend.directeKosten, 400)
  assert.equal(per.get('one:kind')!.berekend.directeKosten, 0) // geannuleerd
  assert.equal(per.get('one:hoofd')!.kosten.find((k) => k.id === 'k2')!.line_id, null)
  assert.equal((await directeKostenPerJaar(admin, 2027)).totaal, 400)
})
// Zoals factuur_bundel: de regels als kopie op de hoofdfactuur, met de verwijzing naar hun eigen factuur.
const regelRij = (id: string, invoice_id: string, d: Rij = {}): Rij => ({ id, invoice_id, volgnr: 1, omschrijving: 'Dienst', aantal: 1, prijs_excl: 800, btw_pct: 21, classificatie: 'dienst', ...d })
const metLijnen = () => {
  const druk = { omschrijving: 'Drukwerk', prijs_excl: 200, classificatie: 'doorgerekende_kost' }
  return {
    invoices: [
      factuur('hoofd', { contract_id: 'A', amount_excl: 2000 }),
      factuur('kind', { contract_id: 'B', status: 'geannuleerd', gebundeld_in: 'hoofd' }),
    ],
    invoice_lines: [
      regelRij('h1', 'hoofd', { prijs_excl: 1000 }),
      regelRij('k1', 'kind'), regelRij('k2', 'kind', { volgnr: 2, ...druk }),
      regelRij('c1', 'hoofd', { volgnr: 2, gebundeld_uit: 'kind' }), regelRij('c2', 'hoofd', { volgnr: 3, gebundeld_uit: 'kind', ...druk }),
    ],
    invoice_costs: [kost('kh', 'hoofd', 100), kost('kd', 'kind', 150, { line_id: 'k2' })],
  }
}
test('een kost aan een lijn van een samengevoegde factuur hangt aan de kopie van die lijn', async () => {
  const { kostenPerFactuur, directeKostenVoorContracten } = await import('../lib/facturen/kosten-data')
  const lees = async (t: ReturnType<typeof metLijnen>, ids = ['hoofd']) => (await kostenPerFactuur(nepDb(t).admin, ids, [])).get('one:hoofd')!
  for (const ids of [['hoofd'], ['hoofd', 'kind']]) {
    const f = await lees(metLijnen(), ids)
    assert.equal(f.kosten.find((k) => k.id === 'kd')!.line_id, 'c2')
    assert.deepEqual([f.berekend.status, f.berekend.directeKosten, f.berekend.waarschuwingen.length], ['volledig', 250, 0])
  }
  // Prijs of tekst van de kopie intussen aangepast: nog altijd dezelfde lijn.
  for (const d of [{ prijs_excl: 210 }, { omschrijving: 'Drukwerk flyers' }]) {
    const t = metLijnen(); Object.assign(t.invoice_lines.find((l) => l.id === 'c2')!, d)
    assert.equal((await lees(t)).kosten.find((k) => k.id === 'kd')!.line_id, 'c2')
  }
  // Met de hand aan een regel van deze factuur gehangen: dat blijft. Kopie weg: de hele factuur.
  const hand = metLijnen(); hand.invoice_costs[1].line_id = 'h1'
  assert.equal((await lees(hand)).kosten.find((k) => k.id === 'kd')!.line_id, 'h1')
  const weg = metLijnen(); weg.invoice_lines = weg.invoice_lines.filter((l) => l.id !== 'c2')
  assert.equal((await lees(weg)).kosten.find((k) => k.id === 'kd')!.line_id, null)
  // Per contract: de kost bij haar eigen contract, en geen valse "voorlopig" bij het contract van de hoofdfactuur.
  const m = await directeKostenVoorContracten(nepDb(metLijnen()).admin, ['A', 'B'])
  assert.deepEqual([m.get('A')!.directeKosten, m.get('A')!.status, m.get('B')!.directeKosten], [100, 'volledig', 150])
  assert.equal((await directeKostenVoorContracten(nepDb(metLijnen()).admin, ['A'])).get('A')!.directeKosten, 100)
})
test('dezelfde kost op twee samengevoegde facturen is geen dubbel, twee keer op één factuur wel', async () => {
  const { kostenPerFactuur } = await import('../lib/facturen/kosten-data')
  const t = samengevoegd(); t.invoice_costs = [kost('k1', 'hoofd', 300, { omschrijving: 'Videograaf' }), kost('k2', 'kind', 300, { omschrijving: 'Videograaf' })]
  const lees = async () => (await kostenPerFactuur(nepDb(t).admin, ['hoofd'], [])).get('one:hoofd')!.berekend
  assert.deepEqual([(await lees()).status, (await lees()).directeKosten], ['volledig', 600])
  t.invoice_costs.push(kost('k3', 'kind', 300, { omschrijving: 'Videograaf' }))
  assert.equal((await lees()).status, 'controle_vereist')
})
test('de regels uit samengevoegde facturen gaan mee, zodat een oud venster ze niet kan wissen', () => {
  const r = normaliseerRegels([regelRij('h1', 'hoofd'), regelRij('c1', 'hoofd', { gebundeld_uit: 'kind' })])
  assert.deepEqual(samengevoegdeRegels(r), ['c1'])
  assert.ok(!('gebundeld_uit' in r[0]))
})
test('per contract blijft een kost bij het contract van de samengevoegde factuur', async () => {
  const { directeKostenVoorContracten } = await import('../lib/facturen/kosten-data')
  const m = await directeKostenVoorContracten(nepDb(samengevoegd()).admin, ['A', 'B'])
  assert.equal(m.get('A')!.directeKosten, 100)
  assert.equal(m.get('B')!.directeKosten, 300)
  // Is de factuur waar ze in zit geannuleerd, dan telt niets.
  const t = samengevoegd(); t.invoices[0].status = 'geannuleerd'
  assert.equal((await directeKostenVoorContracten(nepDb(t).admin, ['A', 'B'])).get('B')!.directeKosten, 0)
  // Vóór de migratie (zonder de kolom) rekent alles zoals vroeger.
  assert.equal((await directeKostenVoorContracten(nepDb(samengevoegd(), { zonderKolom: 'gebundeld_in' }).admin, ['A', 'B'])).get('A')!.directeKosten, 100)
})
test('"geen interne kost" op de factuur botst niet met een kost die meekwam', async () => {
  const { kostenPerFactuur } = await import('../lib/facturen/kosten-data')
  const t = samengevoegd(); t.invoice_costs = [kost('k2', 'kind', 300)]; t.invoices[0].geen_directe_kosten_bevestigd_op = '2026-12-20'
  assert.equal((await kostenPerFactuur(nepDb(t).admin, ['hoofd'], [])).get('one:hoofd')!.berekend.status, 'volledig')
})
test('veel facturen: lijsten in blokken, meer dan 1000 regels, en een fout is nooit € 0 kosten', async () => {
  const { kostenPerFactuur } = await import('../lib/facturen/kosten-data')
  const ids = Array.from({ length: 400 }, (_, i) => `f${String(i).padStart(4, '0')}`)
  const db = {
    invoices: ids.map((id) => factuur(id)),
    invoice_lines: ids.flatMap((id) => Array.from({ length: 10 }, (_, i) => ({ id: `${id}-${i}`, invoice_id: id, volgnr: 10 - i, omschrijving: 'x', aantal: 1, prijs_excl: 100, btw_pct: 21 }))),
    invoice_costs: ids.map((id) => kost(`k-${id}`, id, 10)),
  }
  const { admin, stand } = nepDb(db)
  const per = await kostenPerFactuur(admin, ids, [])
  assert.equal(per.size, 400)
  assert.ok([...per.values()].every((f) => f.lijnen.length === 10 && f.lijnen[0].volgnr === 1 && f.berekend.directeKosten === 10))
  assert.ok(stand.langsteLijst <= 150)
  await assert.rejects(kostenPerFactuur(nepDb(db, { fout: 'invoice_costs' }).admin, ids, []), /even niet bereikbaar/)
})

// ── Factuurnummers ──────────────────────────────────────────────────────────
test('een nummer dat al vertrok, hoort bij één item', async () => {
  const item = { id: 'inv:i1', invoice_id: 'i1', recurring_id: 'r1', maand: '2027-01' }
  assert.ok(isZelfdeItem({ item_id: 'inv:i1', invoice_id: 'i1' }, item))
  assert.ok(isZelfdeItem({ item_id: 'rec:r1:2027-01', invoice_id: null }, item)) // de maand werd een eigen factuur
  assert.ok(!isZelfdeItem({ item_id: 'rec:r1:2027-02', invoice_id: null }, item))
  assert.ok(!isZelfdeItem({ item_id: 'inv:i2', invoice_id: 'i2' }, item))
  assert.ok(!isZelfdeItem({ item_id: 'rec:r1:2027-02', invoice_id: null }, { id: 'rec:r1:2027-01', invoice_id: null, recurring_id: 'r1', maand: '2027-01' }))
  const links = (status: string, item_id: string) => ({ factuur_links: [{ nummer: '2027-0020', status, item_id, invoice_id: null }], factuur_peppol: [] })
  assert.equal(await vertrokOpAnder(nepDb(links('verstuurd', 'inv:i2')).admin, '2027-0020', item), true)
  assert.equal(await vertrokOpAnder(nepDb(links('mislukt', 'inv:i2')).admin, '2027-0020', item), false)
  assert.equal(await vertrokOpAnder(nepDb(links('verstuurd', 'inv:i1')).admin, '2027-0020', item), false)
  // Een andere schrijfwijze is hetzelfde nummer, een langer nummer dat zo eindigt niet.
  assert.equal(await vertrokOpAnder(nepDb(links('onzeker', 'inv:i2')).admin, '2027-20', item), true)
  assert.equal(await vertrokOpAnder(nepDb(links('verstuurd', 'inv:i2')).admin, '2027-020', item), true)
  assert.equal(await vertrokOpAnder(nepDb({ factuur_links: [{ nummer: '2027-0120', status: 'verstuurd', item_id: 'inv:i2', invoice_id: null }], factuur_peppol: [] }).admin, '2027-20', item), false)
  assert.equal(await vertrokOpAnder(nepDb({ factuur_links: [], factuur_peppol: [{ nummer: '2027-0020', status: 'verstuurd', item_id: 'inv:i2', invoice_id: 'i2' }] }).admin, '2027-0020', item), true)
})

// ── Export ──────────────────────────────────────────────────────────────────
test('gefactureerde maanden van een reeks staan in de export', () => {
  const reeks: ExportReeks = { id: 'r', client_id: 'k', description: 'Hosting oktober 2026', service_slug: null, dienst: null, bedrijf: 'nextgenmedia', klant_referentie: null, start_month: '2026-10', invoice_day: 'last', amount_excl: 145, vat_pct: 21 }
  const m = (month: string, d: Partial<ExportMaand> = {}): ExportMaand => ({ recurring_id: 'r', month, billing_date: null, amount_excl: null, vat_pct: null, extern_factuurnummer: null, ...d })
  const uit = exportMaanden([
    m('2026-12', { billing_date: '2026-12-15', amount_excl: 200, vat_pct: 0, extern_factuurnummer: '2027-0004' }), m('2026-11'),
    m('2026-10'), m('2026-12', { verwijderd_op: '2026-12-20' }), m('2026-12', { recurring_id: 'onbekend' }),
  ], [reeks], '2026-11-01', '2026-12-31')
  assert.deepEqual(uit.map((x) => [x.datum, x.omschrijving, x.nummer, x.excl, x.pct]), [
    ['2026-11-30', 'Hosting november 2026', '', 145, 21],
    ['2026-12-15', 'Hosting december 2026', '2027-0004', 200, 0],
  ])
})
