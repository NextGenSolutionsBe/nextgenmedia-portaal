/**
 * De eerste workflow van een deal verrekent de audit: de prijs van de audit zelf, niet wat er nog op
 * dezelfde factuur staat (kilometers, een andere factuur die erin samengevoegd is).
 * Draaien: npx tsx --test tests/audit-verrekening.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { maakWorkflowFactuur } = require('../lib/ngs/facturatie-server') as typeof import('../lib/ngs/facturatie-server')

/** Een audit van 1.040 op factuur `audit` en een workflow van 3.000 die opgeleverd wordt. */
function wereld(audit: Rij = {}, anders: { facturen?: Rij[]; deal?: Rij; workflows?: Rij[]; regels?: Rij[] } = {}) {
  return metKolommen(nepDatabank({
    ngs_deals: [{ id: 'd1', client_id: 'k1', audit_factuur_id: 'audit', audit_prijs: 1040, ...anders.deal }],
    ngs_projecten: [{ id: 'p1', client_id: 'k1' }],
    ngs_workflows: [{ id: 'w1', deal_id: 'd1', project_id: 'p1', naam: 'Offertes opmaken', oplossing: null, prijs: 3000, factuur_id: null, verrekend_bedrag: null }, ...(anders.workflows ?? [])],
    invoices: [{ id: 'audit', client_id: 'k1', status: 'verstuurd', amount_excl: 1040, gebundeld_in: null, cancelled_at: null, ...audit }, ...(anders.facturen ?? [])],
    invoice_lines: (anders.regels ?? []).map((r, i) => ({ id: `l${i}`, invoice_id: 'audit', aantal: 1, korting_pct: 0, korting_eur: 0, ...r })),
  }))
}
type Db = ReturnType<typeof wereld>
const maak = (db: Db) => maakWorkflowFactuur(db as never, 'w1', 'Test')
/** Wat verrekend is, en wat er op de factuur van de workflow staat. */
async function stand(db: Db) {
  const f = await maak(db)
  const rij = db.tabellen.invoices.find((x) => x.voorstel_sleutel === 'ngs-workflow:w1')!
  assert.deepEqual([rij.amount_excl, db.tabellen.ngs_workflows[0].verrekend_bedrag ?? 0], [f!.bedrag, f!.verrekend])
  return [f!.verrekend, f!.bedrag]
}
const hoofd = (d: Rij = {}): Rij => ({ id: 'hoofd', client_id: 'k1', status: 'verstuurd', amount_excl: 2040, gebundeld_in: null, cancelled_at: null, ...d })
const inHoofd = { status: 'geannuleerd', gebundeld_in: 'hoofd' }
const f2 = (d: Rij = {}): Rij => ({ id: 'f2', client_id: 'k1', status: 'te_versturen', amount_excl: 1960, gebundeld_in: null, cancelled_at: null, ...d })

test('de audit gaat van de eerste workflow af', async () => {
  assert.deepEqual(await stand(wereld()), [1040, 1960])
})

test('staat er meer op de factuur van de audit, dan gaat enkel de audit eraf', async () => {
  assert.deepEqual(await stand(wereld({ amount_excl: 4200 })), [1040, 1960], 'een andere factuur is erin samengevoegd')
  assert.deepEqual(await stand(wereld({ amount_excl: 1108.8 })), [1040, 1960], 'met kilometers')
})

test('kreeg de audit een korting, dan gaat enkel af wat de klant betaalde', async () => {
  assert.deepEqual(await stand(wereld({ amount_excl: 900 })), [900, 2100])
})

test('de regel Audit op haar factuur telt, ook als de prijs op de deal intussen anders is', async () => {
  const audit = (d: Rij = {}) => ({ artikel: 'Audit', prijs_excl: 1040, ...d }), km = { artikel: 'Kilometervergoeding', aantal: 160, prijs_excl: 0.43 }
  // Terug naar Audit met één proces minder: de klant betaalde 1.040 en krijgt 1.040 verrekend.
  assert.deepEqual(await stand(wereld({}, { deal: { audit_prijs: 745 }, regels: [audit()] })), [1040, 1960])
  assert.deepEqual(await stand(wereld({}, { deal: { audit_prijs: 1335 }, regels: [audit()] })), [1040, 1960])
  assert.deepEqual(await stand(wereld({ amount_excl: 1108.8 }, { deal: { audit_prijs: 745 }, regels: [audit(), km] })), [1040, 1960])
  assert.deepEqual(await stand(wereld({ amount_excl: 936 }, { regels: [audit({ korting_pct: 10 })] })), [936, 2064])
  // Hernoemd: dan de prijs op de deal, nooit meer dan de factuur.
  assert.deepEqual(await stand(wereld({ amount_excl: 1108.8 }, { regels: [audit({ artikel: 'Doorlichting' }), km] })), [1040, 1960])
})

test('een deal zonder bewaarde prijs van de audit: het bedrag van de factuur', async () => {
  assert.deepEqual(await stand(wereld({}, { deal: { audit_prijs: null } })), [1040, 1960])
})

test('de audit zit in een andere factuur: ze telt zolang die factuur bestaat', async () => {
  assert.deepEqual(await stand(wereld(inHoofd, { facturen: [hoofd()] })), [1040, 1960])
  assert.deepEqual(await stand(wereld(inHoofd, { facturen: [hoofd({ status: 'geannuleerd', cancelled_at: '2027-01-05T10:00:00Z' })] })), [0, 3000])
  assert.deepEqual(await stand(wereld(inHoofd, { facturen: [hoofd({ status: 'gecrediteerd' })] })), [0, 3000])
})

test('een geannuleerde audit, of een audit die al verrekend is, gaat er niet af', async () => {
  assert.deepEqual(await stand(wereld({ status: 'geannuleerd' })), [0, 3000])
  assert.deepEqual(await stand(wereld({}, { workflows: [{ id: 'w2', deal_id: 'd1', factuur_id: 'f2', verrekend_bedrag: 1040 }], facturen: [f2()] })), [0, 3000])
})

test('is de factuur van de workflow die ze verrekende er niet meer, dan gaat de audit van deze af', async () => {
  const met = (factuur_id: string | null, ...facturen: Rij[]) => wereld({}, { workflows: [{ id: 'w2', deal_id: 'd1', factuur_id, verrekend_bedrag: 1040 }], facturen })
  assert.deepEqual(await stand(met('f2', f2({ status: 'geannuleerd', cancelled_at: '2027-01-05T10:00:00Z' }))), [1040, 1960], 'geannuleerd')
  assert.deepEqual(await stand(met(null)), [1040, 1960], 'verwijderd')
  assert.deepEqual(await stand(met('f2', f2(inHoofd), hoofd())), [0, 3000], 'samengevoegd in een factuur die bestaat')
  assert.deepEqual(await stand(met('f2', f2(inHoofd), hoofd({ status: 'geannuleerd' }))), [1040, 1960], 'samengevoegd in een factuur die wegviel')
})

test('lukt een lezing niet, dan komt er geen factuur met een fout bedrag; de volgende keer wel de juiste', async () => {
  // Welke lezing van die tabel mislukt: de eerste van ngs_workflows is de workflow zelf, de tweede of de audit al verrekend is.
  for (const [tabel, keer] of [['ngs_projecten', 1], ['ngs_deals', 1], ['invoices', 1], ['invoices', 2], ['ngs_workflows', 2], ['invoice_lines', 1]] as const) {
    const db = wereld(inHoofd, { facturen: [hoofd()] })
    let n = 0
    db.fout = (t, s) => (t === tabel && s === 'select' && ++n === keer ? 'even niet bereikbaar' : undefined)
    await assert.rejects(maak(db), /even niet bereikbaar/, `${tabel} ${keer}`)
    assert.deepEqual(db.schrijf, [])
    db.fout = null
    assert.deepEqual(await stand(db), [1040, 1960])
  }
})

test('enkel de eigen regel Audit telt: niet wat van een andere factuur bij kwam, niet een andere dienst', async () => {
  const audit = (d: Rij = {}) => ({ artikel: 'Audit', prijs_excl: 1040, gebundeld_uit: null, ...d })
  // Twee audits van dezelfde klant samen op één factuur: elke deal verrekent enkel de zijne.
  assert.deepEqual(await stand(wereld({ amount_excl: 1785 }, { regels: [audit(), audit({ prijs_excl: 745, gebundeld_uit: 'audit2' })] })), [1040, 1960])
  const kopie = audit({ invoice_id: 'hoofd', gebundeld_uit: 'audit' }), zelf = audit({ invoice_id: 'hoofd', prijs_excl: 745 })
  assert.deepEqual(await stand(wereld(inHoofd, { facturen: [hoofd({ amount_excl: 1785 })], deal: { audit_prijs: 745 }, regels: [audit(), kopie, zelf] })), [1040, 1960])
  // Haar regel aangevuld, met een andere dienst erbij, en de prijs op de deal intussen anders.
  assert.deepEqual(await stand(wereld({ amount_excl: 1540 }, { deal: { audit_prijs: 745 }, regels: [audit({ artikel: 'Audit (2 processen)' }), audit({ artikel: 'Licentie', prijs_excl: 500 })] })), [1040, 1960])
})

test('kan de app de workflow zelf niet lezen, dan zegt ze het en komt er geen factuur', async () => {
  const db = wereld()
  db.fout = (t, s) => (t === 'ngs_workflows' && s === 'select' ? 'even niet bereikbaar' : undefined)
  await assert.rejects(maak(db), /even niet bereikbaar/)
  assert.deepEqual(db.schrijf, [])
  db.fout = null
  assert.deepEqual(await stand(db), [1040, 1960])
})
