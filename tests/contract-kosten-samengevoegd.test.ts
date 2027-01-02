/**
 * Kosten en winst van een contract als haar facturen in een andere factuur samengevoegd zijn: dezelfde kosten als in Facturen
 * en Vesting, voor en na het samenvoegen, ook over contracten heen.
 * Draaien: npx tsx --test tests/contract-kosten-samengevoegd.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { laadAflettering } from '../lib/contracten/aflettering-server'
import { directeKostenVoorContracten, kostenPerFactuur } from '../lib/facturen/kosten-data'

const factuur = (id: string, contract_id: string | null, d: Rij = {}): Rij => ({ id, client_id: 'k', contract_id, kind: 'client', status: 'te_versturen', description: id, invoice_date: '2027-01-31', invoice_month: '2027-01', amount_excl: 1000, vat_pct: 21, amount_incl: 1210, contract_bedrag_excl: 1000, gebundeld_in: null, ...d })
const regel = (invoice_id: string, d: Rij = {}): Rij => ({ id: `regel-${invoice_id}`, invoice_id, recurring_id: null, volgnr: 1, omschrijving: `Werk ${invoice_id}`, aantal: 1, prijs_excl: 1000, btw_pct: 21, classificatie: 'dienst', is_extra: false, contract_id: null, gebundeld_uit: null, ...d })
const kost = (invoice_id: string, kostprijs_excl: number | null, d: Rij = {}): Rij => ({ id: `kost-${invoice_id}-${kostprijs_excl}`, invoice_id, recurring_id: null, maand: null, line_id: null, omschrijving: `Kost ${invoice_id}`, kostprijs_excl, status: 'actief', ...d })

/** Twee facturen van € 1.000 met een kost van € 100 en € 400 (en een geannuleerde kost). */
function wereld(contractVanTweede: string) {
  const db: any = nepDatabank({
    contracts: ['A', 'B', 'C'].map((id) => ({ id, end_date: '2027-12-31', contract_waarde_excl: 2000 })),
    invoices: [factuur('een', 'A'), factuur('twee', contractVanTweede)],
    invoice_lines: [regel('een'), regel('twee')],
    invoice_costs: [kost('een', 100), kost('twee', 400, { line_id: 'regel-twee' }), kost('twee', 50, { status: 'geannuleerd' })],
  })
  const from = db.from.bind(db)
  db.from = (tabel: string) => { const q = from(tabel); q.or = () => q; return q } // enkel klantfacturen in deze test
  const rij = (id: string) => db.tabellen.invoices.find((f: Rij) => f.id === id)
  return {
    db, rij,
    /** Zoals factuur_bundel: de regels als kopie met hun eigen contract, de andere factuur op geannuleerd met een verwijzing. */
    voegSamen(hoofd: string, andere: string) {
      const h = rij(hoofd), a = rij(andere)
      for (const l of db.tabellen.invoice_lines.filter((x: Rij) => x.invoice_id === andere)) db.tabellen.invoice_lines.push({ ...l, id: `kopie-${l.id}`, invoice_id: hoofd, volgnr: 9, contract_id: l.contract_id ?? a.contract_id, gebundeld_uit: andere })
      Object.assign(h, { amount_excl: h.amount_excl + a.amount_excl, contract_bedrag_excl: h.contract_bedrag_excl + a.contract_bedrag_excl })
      Object.assign(a, { status: 'geannuleerd', gebundeld_in: hoofd })
    },
    /** Omzet, kosten en winst van een contract zoals het Financieel overzicht ze toont. */
    async winst(id: string) {
      const c = (await laadAflettering(db, [id])).get(id)!
      const zichtbaar = c.items.filter((i) => i.status !== 'geannuleerd').map((i) => c.winst.perItem[i.sleutel]?.kostenCent ?? 0)
      return { ...c.winst, bedragen: [c.winst.omzetCent, c.winst.kostenCent, c.winst.winstCent].map((x) => x / 100), rijen: zichtbaar.map((x) => x / 100) }
    },
    /** Dezelfde kosten zoals Facturen en Vesting ze rekenen. */
    async direct(id: string) { return (await directeKostenVoorContracten(db, [id])).get(id)?.directeKosten ?? 0 },
  }
}

test('samenvoegen verandert niets aan de kosten en de winst van het contract', async () => {
  for (const [hoofd, andere] of [['een', 'twee'], ['twee', 'een']]) {
    const w = wereld('A')
    assert.deepEqual([(await w.winst('A')).bedragen, await w.direct('A')], [[2000, 500, 1500], 500])
    w.voegSamen(hoofd, andere)
    const na = await w.winst('A')
    assert.deepEqual([na.bedragen, na.aantalKosten, await w.direct('A')], [[2000, 500, 1500], 2, 500])
    // De factuur waar ze in zit toont alles, zoals bij Kosten en winst van die factuur.
    assert.deepEqual(na.rijen, [500])
    assert.equal((await kostenPerFactuur(w.db, [hoofd], [])).get(`one:${hoofd}`)!.berekend.directeKosten, 500)
    // Nog te factureren, en daarna gefactureerd.
    assert.equal(na.winstGefactureerdCent, 0)
    w.rij(hoofd).status = 'verstuurd'
    assert.equal((await w.winst('A')).winstGefactureerdCent, 150000)
  }
})

test('over contracten heen houdt elk contract zijn eigen kosten', async () => {
  const w = wereld('B')
  const stand = async () => [(await w.winst('A')).bedragen, (await w.winst('B')).bedragen, await w.direct('A'), await w.direct('B')]
  const zoals = [[1000, 100, 900], [1000, 400, 600], 100, 400]
  assert.deepEqual(await stand(), zoals)
  w.voegSamen('een', 'twee')
  assert.deepEqual(await stand(), zoals)
  assert.deepEqual([(await w.winst('A')).rijen, (await w.winst('B')).rijen], [[100], [400]])
  // Ook in de lijst van alle contracten.
  const alle = await laadAflettering(w.db)
  assert.deepEqual(['A', 'B', 'C'].map((id) => alle.get(id)!.winst.kostenCent / 100), [100, 400, 0])
  // Hangt iemand de kost in Facturen aan een regel van een ander contract, of gaat de kopie van de factuur: het blijft haar kost.
  const k = w.db.tabellen.invoice_costs[1]
  w.db.tabellen.invoice_lines.push(regel('een', { id: 'regel-c', contract_id: 'C', prijs_excl: 0 }))
  for (const line_id of ['regel-een', 'regel-c', null]) { k.line_id = line_id; assert.deepEqual(await stand(), zoals) }
  w.db.tabellen.invoice_lines = w.db.tabellen.invoice_lines.filter((l: Rij) => !l.gebundeld_uit)
  assert.deepEqual([(await w.winst('B')).kostenCent, await w.direct('B')], [40000, 400])
})

test('een kost aan een regel van een derde contract blijft bij dat contract, ook na het samenvoegen', async () => {
  const w = wereld('B')
  w.db.tabellen.invoice_lines.find((l: Rij) => l.id === 'regel-twee').contract_id = 'C'
  const stand = async () => [...await Promise.all(['A', 'B', 'C'].map((id) => w.direct(id))), ...await Promise.all(['A', 'B', 'C'].map(async (id) => (await w.winst(id)).kostenCent / 100))]
  assert.deepEqual(await stand(), [100, 0, 400, 100, 0, 400])
  w.voegSamen('een', 'twee')
  assert.deepEqual(await stand(), [100, 0, 400, 100, 0, 400])
  const samen = await directeKostenVoorContracten(w.db, ['A', 'B', 'C'])
  assert.deepEqual(['A', 'B', 'C'].map((id) => samen.get(id)?.directeKosten ?? 0), [100, 0, 400])
  // Gaat de factuur waar ze in zit niet door, dan telt er niets.
  w.rij('een').status = 'geannuleerd'
  assert.deepEqual(await stand(), [0, 0, 0, 0, 0, 0])
})

test('een kost zonder prijs maakt de winst ook na het samenvoegen voorlopig', async () => {
  const w = wereld('A')
  w.db.tabellen.invoice_costs[1].kostprijs_excl = null
  w.voegSamen('een', 'twee')
  const na = await w.winst('A')
  assert.deepEqual([na.kostenCent, na.aantalKosten, na.zonderPrijs], [10000, 2, 1])
})

test('gaat de factuur waar ze in zit niet door, of is een factuur gewoon geannuleerd, dan telt niets', async () => {
  for (const status of ['geannuleerd', 'gecrediteerd']) {
    const w = wereld('B')
    w.voegSamen('een', 'twee')
    w.rij('een').status = status
    assert.deepEqual([(await w.winst('A')).kostenCent, (await w.winst('B')).kostenCent, await w.direct('B')], [0, 0, 0])
  }
  const w = wereld('A')
  w.rij('twee').status = 'geannuleerd'
  assert.deepEqual([(await w.winst('A')).bedragen, await w.direct('A')], [[1000, 100, 900], 100])
})

test('een kost op de factuur zelf aan een regel van een ander contract telt bij dat contract, ook in Vesting', async () => {
  const w = wereld('B')
  const stand = async () => [(await w.winst('A')).kostenCent / 100, (await w.winst('B')).kostenCent / 100, await w.direct('A'), await w.direct('B')]
  w.voegSamen('een', 'twee')
  const nieuw = kost('een', 70, { line_id: 'kopie-regel-twee' })
  w.db.tabellen.invoice_costs.push(nieuw)
  assert.deepEqual(await stand(), [100, 470, 100, 470])
  const samen = await directeKostenVoorContracten(w.db, ['A', 'B'])
  assert.deepEqual([samen.get('A')!.directeKosten, samen.get('B')!.directeKosten], [100, 470])
  // Aan een gewone regel, aan geen regel, of geannuleerd: zoals altijd.
  for (const d of [{ line_id: 'regel-een' }, { line_id: null }]) { Object.assign(nieuw, d); assert.deepEqual(await stand(), [170, 400, 170, 400]) }
  Object.assign(nieuw, { line_id: 'kopie-regel-twee', status: 'geannuleerd' })
  assert.deepEqual(await stand(), [100, 400, 100, 400])
  // Zonder prijs: voorlopig bij het juiste contract. Gaat de factuur niet door, dan telt niets.
  Object.assign(nieuw, { status: 'actief', kostprijs_excl: null })
  assert.deepEqual([(await directeKostenVoorContracten(w.db, ['A'])).get('A')!.kostenOnbekend, (await directeKostenVoorContracten(w.db, ['B'])).get('B')!.kostenOnbekend], [0, 1])
  w.rij('een').status = 'geannuleerd'
  assert.deepEqual([await w.direct('A'), await w.direct('B')], [0, 0])
})
