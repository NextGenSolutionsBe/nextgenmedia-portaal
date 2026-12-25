/**
 * De facturen van NextGenSolutions die bij een fasewissel klaarkomen: de audit vooraf, een workflow bij de
 * oplevering. Lukt dat even niet, dan zegt de app het en probeert ze het zelf opnieuw. Niemand hoeft ze met
 * de hand te maken, want dan zouden er twee zijn.
 * Draaien: npx tsx --test tests/solutions-facturen.test.ts
 */
import { nepDatabank } from './hulp-nepdatabank'
import { metKolommen } from './hulp-factuurroutes'
import Module from 'module'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

// De algemene hulp kent enkel de btw; de prijs van de audit komt ook uit de instellingen (450 + 295 per proces).
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/instellingen\/laden$/.test(req)) return { leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 }, werking: STANDAARD_WERKING }) }
  return vorige.call(this, req, parent, isMain)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const { verplaatsDeal } = require('../lib/ngs/server') as typeof import('../lib/ngs/server')
const { workflowActie } = require('../lib/ngs/workflow-levering-server') as typeof import('../lib/ngs/workflow-levering-server')
/* eslint-enable @typescript-eslint/no-require-imports */

const logboek: string[] = []
console.error = (...a: unknown[]) => { logboek.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(' ')) }

const DEAL = '11111111-1111-4111-8111-111111111111', PROJECT = '22222222-2222-4222-8222-222222222222', WF = '33333333-3333-4333-8333-333333333333', KLANT = '44444444-4444-4444-8444-444444444444'
const wereld = () => metKolommen(nepDatabank({
  ngs_deals: [{ id: DEAL, bedrijf: 'Voorbeeld', client_id: KLANT, fase: 'opvolgen', created_at: '2026-12-01T10:00:00Z', beslist_alleen: true }],
  ngs_projecten: [{ id: PROJECT, deal_id: DEAL, client_id: KLANT, fase: 'in_bouw' }],
  ngs_workflows: [{
    id: WF, deal_id: DEAL, project_id: PROJECT, naam: 'Offertes opmaken', oplossing: null, prijs: 3000, volgorde: 1, fase: 'bouw', interface_of_logboek: true,
    opname_link: 'https://voorbeeld.test/opname', video_link: 'https://voorbeeld.test/video', video_gestuurd_op: '2026-12-20T10:00:00Z',
  }],
  invoices: [], invoice_lines: [],
}))
type Db = ReturnType<typeof wereld>
const naarAudit = (db: Db, processen = 2) => verplaatsDeal(db as never, DEAL, { naar: 'audit', processen, audit_buiten_app: true, auditdag_op: '2027-01-11', presentatie_op: '2027-01-13' }, 'Test')
const wfNaar = (db: Db, naar: string) => workflowActie(db as never, { actie: 'wf.fase', workflow: WF, naar }, 'Test')
/** Vraag nummer `van` op een tabel mislukt, en de `keer - 1` erna ook. */
const faal = (db: Db, tabel: string, soort: string, van: number, keer: number) => { let n = 0; db.fout = (t, s) => (t === tabel && s === soort && ++n >= van && n < van + keer ? `permission denied for table ${tabel}` : undefined) }
const facturen = (db: Db) => db.tabellen.invoices.map((f) => [f.description, f.amount_excl])
/** Een melding op het scherm: zegt dat het opnieuw kan, nooit de tekst van de databank of dat iemand de factuur zelf maakt. */
function melding(tekst: unknown) {
  assert.match(String(tekst), /factuur kon niet klaargezet worden\./i)
  assert.doesNotMatch(String(tekst), /permission|ngs_|invoices|met de hand/i)
  assert.match(logboek.at(-1) ?? '', /permission denied/)
}

// Welke vraag van de auditfactuur mislukt: de deal lezen (na de lezing van de fasewissel zelf), de factuur maken, haar aan de deal hangen.
const AUDIT_FOUTEN = [['ngs_deals', 'select', 2], ['invoices', 'insert', 1], ['ngs_deals', 'update', 2]] as const

test('de auditfactuur lukt even niet: de app probeert het meteen opnieuw en er komt er precies één', async () => {
  for (const [tabel, soort, van] of AUDIT_FOUTEN) {
    const db = wereld()
    faal(db, tabel, soort, van, 1)
    assert.equal((await naarAudit(db)).waarschuwing, null, `${tabel} ${soort}`)
    assert.deepEqual(facturen(db), [['Audit Voorbeeld', 1040]])
    assert.equal(db.tabellen.ngs_deals[0].audit_factuur_id, db.tabellen.invoices[0].id)
  }
})

test('blijft de auditfactuur mislukken, dan zegt de app hoe ze er alsnog komt', async () => {
  for (const [tabel, soort, van] of AUDIT_FOUTEN) {
    const db = wereld()
    // Een factuur bewaren probeert de app zelf al twee keer.
    faal(db, tabel, soort, van, tabel === 'invoices' ? 4 : 2)
    const r = await naarAudit(db)
    assert.equal(r.deal.fase, 'audit')
    melding(r.waarschuwing)
    assert.match(r.waarschuwing!, /terug op Opvolgen voorstel en dan weer op Audit/)
    // Wie dat doet, heeft de factuur, één keer.
    db.fout = null
    await verplaatsDeal(db as never, DEAL, { naar: 'opvolgen' }, 'Test')
    assert.equal((await naarAudit(db)).waarschuwing, null)
    assert.deepEqual(facturen(db), [['Audit Voorbeeld', 1040]])
    assert.equal(db.tabellen.ngs_deals[0].audit_factuur_id, db.tabellen.invoices[0].id)
  }
})

// De factuur van een workflow: de workflow lezen (na de twee lezingen van de fasewissel zelf), haar project, haar deal, de factuur maken, haar aan de workflow hangen.
const WF_FOUTEN = [['ngs_workflows', 'select', 3], ['ngs_projecten', 'select', 2], ['ngs_deals', 'select', 1], ['invoices', 'insert', 1], ['ngs_workflows', 'update', 2]] as const

test('de factuur van een workflow lukt niet bij de oplevering: ze komt bij de volgende fase, precies één keer', async () => {
  for (const [tabel, soort, van] of WF_FOUTEN) {
    const db = wereld()
    faal(db, tabel, soort, van, tabel === 'invoices' ? 2 : 1)
    const r = await wfNaar(db, 'oplevering')
    assert.equal(db.tabellen.ngs_workflows[0].fase, 'oplevering', 'de fase zelf is wel gezet')
    melding(r.waarschuwing)
    assert.match(String(r.waarschuwing), /volgende stap van deze workflow/)
    db.fout = null
    assert.equal((await wfNaar(db, 'nazorg')).waarschuwing, undefined)
    assert.deepEqual(facturen(db), [['Offertes opmaken', 3000]], `${tabel} ${soort}`)
    assert.equal(db.tabellen.ngs_workflows[0].factuur_id, db.tabellen.invoices[0].id)
  }
})

test('mislukt het bij Klaar, waar geen fase meer na komt, dan zegt de app terug naar Nazorg', async () => {
  const db = wereld()
  faal(db, 'ngs_deals', 'select', 1, 1)
  const r = await wfNaar(db, 'klaar')
  melding(r.waarschuwing)
  assert.match(String(r.waarschuwing), /terug op Nazorg/)
  db.fout = null
  await wfNaar(db, 'nazorg')
  assert.deepEqual(facturen(db), [['Offertes opmaken', 3000]])
})

test('een audit die later minder processen kreeg: de workflow verrekent wat de klant voor de audit betaalde', async () => {
  const db = wereld()
  await naarAudit(db, 2)
  db.tabellen.invoices[0].status = 'verstuurd'
  await verplaatsDeal(db as never, DEAL, { naar: 'opvolgen' }, 'Test')
  await naarAudit(db, 1)
  assert.equal(db.tabellen.ngs_deals[0].audit_prijs, 745)
  assert.deepEqual(facturen(db), [['Audit Voorbeeld', 1040]], 'er komt geen tweede auditfactuur')
  await wfNaar(db, 'oplevering')
  assert.deepEqual(facturen(db), [['Audit Voorbeeld', 1040], ['Offertes opmaken', 1960]])
  assert.equal(db.tabellen.ngs_workflows[0].verrekend_bedrag, 1040)
})
