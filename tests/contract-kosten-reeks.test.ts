/**
 * Vesting en het Financieel overzicht van een contract rekenen met dezelfde kosten: ook die bij een maand van een
 * maandreeks, die van een factuur waarvan alle regels bij een ander contract horen, en een kost zonder prijs.
 * Draaien: npx tsx --test tests/contract-kosten-reeks.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { laadAflettering } from '../lib/contracten/aflettering-server'
import { directeKostenVoorContracten } from '../lib/facturen/kosten-data'

const wereld = (tabellen: Record<string, Rij[]>) => {
  const db: any = nepDatabank({ contracts: ['A', 'B', 'C'].map((id) => ({ id, end_date: '2099-12-31', contract_waarde_excl: 2000 })), invoices: [], invoice_lines: [], invoice_costs: [], recurring_invoices: [], recurring_invoice_months: [], ...tabellen })
  const from = db.from.bind(db)
  db.from = (tabel: string) => { const q = from(tabel); q.or = () => q; return q } // enkel klantfacturen in deze test
  return db
}
const reeks = (d: Rij = {}): Rij => ({ id: 'reeks', contract_id: 'A', client_id: 'k', description: 'Hosting', start_month: '2027-01', end_month: '2027-12', amount_excl: 145, vat_pct: 21, invoice_day: 'last', active: true, deleted_at: null, ...d })
const factuur = (id: string, contract_id: string | null, d: Rij = {}): Rij => ({ id, client_id: 'k', contract_id, kind: 'client', status: 'te_versturen', description: id, invoice_date: '2027-01-31', invoice_month: '2027-01', amount_excl: 1000, amount_incl: 1210, vat_pct: 21, contract_bedrag_excl: 1000, gebundeld_in: null, ...d })
const regel = (invoice_id: string, d: Rij = {}): Rij => ({ id: `regel-${invoice_id}`, invoice_id, recurring_id: null, volgnr: 1, omschrijving: `Werk ${invoice_id}`, aantal: 1, prijs_excl: 1000, btw_pct: 21, korting_pct: 0, classificatie: 'dienst', contract_id: null, is_extra: false, ...d })
let nr = 0
const kost = (d: Rij): Rij => ({ id: `kost-${++nr}`, invoice_id: null, recurring_id: null, maand: null, line_id: null, omschrijving: `Kost ${nr}`, kostprijs_excl: 100, status: 'actief', created_at: `2026-12-01T10:00:${String(nr % 60).padStart(2, '0')}Z`, ...d })

const overzicht = async (db: any, id: string) => (await laadAflettering(db, [id])).get(id)!.winst
const vesting = async (db: any, id: string) => (await directeKostenVoorContracten(db, [id])).get(id) ?? { directeKosten: 0, kostenOnbekend: 0, status: 'geen_directe_kosten' }

test('een kost bij een maand van een reeks gaat er in Vesting ook af', async () => {
  const db = wereld({
    recurring_invoices: [reeks()],
    recurring_invoice_months: [{ id: 'm1', recurring_id: 'reeks', month: '2027-01', status: 'verstuurd' }],
    invoice_costs: [kost({ recurring_id: 'reeks', maand: '2027-01', kostprijs_excl: 600 }), kost({ recurring_id: 'reeks', maand: '2027-02', kostprijs_excl: 40 })],
  })
  assert.equal((await overzicht(db, 'A')).kostenCent, 64000)
  assert.deepEqual([(await vesting(db, 'A')).directeKosten, (await vesting(db, 'A')).status], [640, 'volledig'])
  assert.equal((await vesting(db, 'B')).directeKosten, 0)
  // Zonder prijs: voorlopig, en niet als € 0.
  db.tabellen.invoice_costs[1].kostprijs_excl = null
  const v = await vesting(db, 'A')
  assert.deepEqual([v.directeKosten, v.kostenOnbekend, v.status], [600, 1, 'voorlopig'])
})

test('een maand die weggehaald, geannuleerd of voorbij het einde is, telt niet; een maand met een eigen factuur via die factuur', async () => {
  const maand = (d: Rij) => ({ id: 'm1', recurring_id: 'reeks', month: '2027-01', status: 'te_versturen', ...d })
  for (const d of [{ verwijderd_op: '2026-12-01T10:00:00Z' }, { status: 'geannuleerd' }]) {
    const db = wereld({ recurring_invoices: [reeks()], recurring_invoice_months: [maand(d)], invoice_costs: [kost({ recurring_id: 'reeks', maand: '2027-01' })] })
    assert.deepEqual([(await overzicht(db, 'A')).kostenCent, (await vesting(db, 'A')).directeKosten], [0, 0])
  }
  const korter = wereld({ recurring_invoices: [reeks({ end_month: '2027-03' })], invoice_costs: [kost({ recurring_id: 'reeks', maand: '2027-04' })] })
  assert.deepEqual([(await overzicht(korter, 'A')).kostenCent, (await vesting(korter, 'A')).directeKosten], [0, 0])
  // De factuur van die maand heeft zelf nog geen contract: ze hoort bij dat van de reeks.
  const eigen = wereld({ recurring_invoices: [reeks()], recurring_invoice_months: [maand({ invoice_id: 'f' })], invoices: [factuur('f', null)], invoice_lines: [regel('f')], invoice_costs: [kost({ invoice_id: 'f', kostprijs_excl: 70 }), kost({ recurring_id: 'reeks', maand: '2027-01' })] })
  assert.deepEqual([(await overzicht(eigen, 'A')).kostenCent, (await vesting(eigen, 'A')).directeKosten], [7000, 70])
})

test('horen alle regels van een factuur bij een ander contract, dan ook de kost van de hele factuur', async () => {
  const db = wereld({ invoices: [factuur('f', 'B')], invoice_lines: [regel('f', { contract_id: 'C' })], invoice_costs: [kost({ invoice_id: 'f', kostprijs_excl: 600 })] })
  for (const [id, som] of [['B', 0], ['C', 600]] as const) assert.deepEqual([(await overzicht(db, id)).kostenCent / 100, (await vesting(db, id)).directeKosten], [som, som], id)
  // Twee contracten op één factuur: de kost van de hele factuur blijft bij het contract van de factuur.
  db.tabellen.invoice_lines.push(regel('f', { id: 'regel-2' }))
  for (const [id, som] of [['B', 600], ['C', 0]] as const) assert.deepEqual([(await overzicht(db, id)).kostenCent / 100, (await vesting(db, id)).directeKosten], [som, som], id)
})

test('een kost zonder prijs maakt het contract voorlopig waar ze telt, niet dat van de factuur', async () => {
  const db = wereld({ invoices: [factuur('f', 'A')], invoice_lines: [regel('f'), regel('f', { id: 'regel-c', contract_id: 'C', prijs_excl: 0 })], invoice_costs: [kost({ invoice_id: 'f', line_id: 'regel-c', kostprijs_excl: null })] })
  const beide = await directeKostenVoorContracten(db, ['A', 'C'])
  assert.deepEqual(['A', 'C'].map((id) => [beide.get(id)!.kostenOnbekend, beide.get(id)!.status]), [[0, 'volledig'], [1, 'voorlopig']])
  // Een doorgerekende lijn zonder kost blijft voorlopig bij het contract van de factuur.
  db.tabellen.invoice_lines.push(regel('f', { id: 'regel-kost', classificatie: 'doorgerekende_kost', prijs_excl: 0 }))
  assert.equal((await vesting(db, 'A')).status, 'voorlopig')
})

test('driehonderd willekeurige contracten: Vesting en het Financieel overzicht geven telkens dezelfde kosten', async () => {
  let zaad = 7
  const kies = <T,>(l: readonly T[]): T => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return l[zaad % l.length] }
  for (let ronde = 0; ronde < 300; ronde++) {
    const t: Record<string, Rij[]> = { invoices: [], invoice_lines: [], invoice_costs: [], recurring_invoices: [], recurring_invoice_months: [] }
    for (const id of ['f1', 'f2', 'f3']) {
      const van = kies(['A', 'B', 'C', null] as const)
      t.invoices.push(factuur(id, van, { status: kies(['te_versturen', 'verstuurd', 'geannuleerd', 'gecrediteerd', 'te_versturen']) }))
      for (let i = 0; i < kies([0, 1, 2, 2]); i++) t.invoice_lines.push(regel(id, { id: `${id}-${i}`, volgnr: i, contract_id: kies([null, null, 'A', 'B', 'C'] as const) }))
      for (let i = 0; i < kies([0, 1, 2]); i++) t.invoice_costs.push(kost({ invoice_id: id, kostprijs_excl: kies([100, 25.5, null, 40]), status: kies(['actief', 'actief', 'geannuleerd']), line_id: kies([null, `${id}-0`, `${id}-1`]) }))
    }
    // Een kost hangt enkel aan een lijn die er is.
    for (const k of t.invoice_costs) if (!t.invoice_lines.some((l) => l.id === k.line_id)) k.line_id = null
    for (const id of ['r1', 'r2']) {
      t.recurring_invoices.push(reeks({ id, contract_id: kies(['A', 'B', 'C', null] as const), end_month: kies(['2027-03', '2027-12', null] as const), deleted_at: kies([null, null, '2026-12-01T10:00:00Z']) }))
      for (const month of ['2027-01', '2027-02']) if (kies([true, false])) t.recurring_invoice_months.push({ id: `${id}-${month}`, recurring_id: id, month, status: kies(['te_versturen', 'verstuurd', 'geannuleerd']), verwijderd_op: kies([null, null, '2026-12-02T10:00:00Z']), invoice_id: null })
      for (const maand of ['2027-01', '2027-02', '2027-05']) if (kies([true, false])) t.invoice_costs.push(kost({ recurring_id: id, maand, kostprijs_excl: kies([10, 33.33, null]), status: kies(['actief', 'geannuleerd', 'actief']) }))
    }
    const db = wereld(t)
    const samen = await directeKostenVoorContracten(db, ['A', 'B', 'C'])
    const alle = await laadAflettering(db)
    for (const id of ['A', 'B', 'C']) {
      const w = alle.get(id)!.winst, d = samen.get(id)
      assert.deepEqual([d?.directeKosten ?? 0, d?.kostenOnbekend ?? 0], [w.kostenCent / 100, w.zonderPrijs], `ronde ${ronde}, contract ${id}: ${JSON.stringify(t)}`)
    }
  }
})
